import { test, expect, type APIRequestContext } from "@playwright/test";

type Kind = "report" | "automation" | "investigation";
type Covers = { all: boolean; kinds: Kind[]; ids: Record<Kind, string[]> };
type AlertRow = { id: string; name: string; covers: Covers };

async function listAlerts(request: APIRequestContext): Promise<AlertRow[]> {
  return (await (await request.get("/api/alerts")).json()).data as AlertRow[];
}

const coversJob = (c: Covers, jobId: string) => c.all || c.kinds.includes("report") || c.ids.report.includes(jobId);

test("sidebar: Alerts sits between Drift and Catalog, and there is no Groups", async ({ page }) => {
  await page.goto("/dashboard");
  const aside = page.locator("aside").first();
  const labels = await aside.locator("nav a").allTextContents();
  const at = labels.indexOf("Alerts");
  expect(labels.slice(at - 1, at + 2)).toEqual(["Drift", "Alerts", "Catalog"]);
  await expect(aside.getByTestId("nav-groups")).toHaveCount(0);
  await aside.getByTestId("nav-alerts").click();
  await expect(page).toHaveURL(/\/alerts$/);
  await expect(page.getByTestId("alerts-page")).toBeVisible();
});

test("alerts: create in the side panel, edit When, see it on the job, delete it", async ({ page }) => {
  const suffix = Math.random().toString(36).slice(2, 8);
  const jobName = `E2E Alert Job ${suffix}`;
  const alertName = `E2E Alert ${suffix}`;
  const email = `e2e-alert-${suffix}@contoso.com`;

  const res = await page.request.post("/api/jobs", {
    data: { name: jobName, reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily" },
  });
  expect(res.ok()).toBeTruthy();
  const jobId = (await res.json()).data.id as string;

  // Create: name, When, Covers = one picked job, one typed email.
  await page.goto("/alerts");
  await page.getByTestId("alert-new").click();
  const panel = page.getByTestId("alert-panel");
  await expect(panel).toBeVisible();
  await panel.getByTestId("alert-name").fill(alertName);
  await panel.getByTestId("alert-when").selectOption("found");
  // Covers is one checklist: a new alert starts on "Every job", which locks everything under it.
  const item = panel.getByTestId(`alert-cover-item-report-${jobId}`);
  await expect(panel.getByTestId("alert-cover-summary")).toHaveText("Covers every job");
  await panel.getByTestId("alert-cover-search").fill(jobName);
  await expect(item).toBeChecked();
  await expect(item).toBeDisabled();
  await panel.getByTestId("alert-cover-all").uncheck();
  await expect(panel.getByTestId("alert-cover-summary")).toHaveText("Covers nothing yet");
  await item.check();
  await expect(panel.getByTestId("alert-cover-summary")).toHaveText("Covers 1 report");
  await panel.getByTestId("alert-email-input").fill(email);
  await panel.getByTestId("alert-email-input").press("Enter");
  await expect(panel.getByTestId("alert-emails")).toContainText(email);
  await panel.getByTestId("alert-save").click();
  await expect(panel).toHaveCount(0);

  const row = page.getByTestId(`alert-row-${alertName}`);
  await expect(row).toContainText("1 report");
  await expect(row).toContainText(email);
  await expect(row).toContainText("Only when something is found");

  // Edit by address: When becomes Every run.
  const alertId = (await listAlerts(page.request)).find((a) => a.name === alertName)?.id;
  expect(alertId).toBeTruthy();
  await page.goto(`/alerts?edit=${encodeURIComponent(alertId!)}`);
  await expect(panel.getByTestId("alert-name")).toHaveValue(alertName);
  await panel.getByTestId("alert-when").selectOption("every_run");
  await panel.getByTestId("alert-save").click();
  await expect(panel).toHaveCount(0);
  await expect(row).toContainText("Every run");

  // The job's panel lists the alert, ticked, in its Email section; unticking and ticking apply at once.
  await page.goto(`/jobs?edit=job:${jobId}`);
  const emailSection = page.getByTestId("report-panel").getByTestId("covering-alerts");
  await expect(emailSection).toContainText("Every run");
  const box = emailSection.getByTestId(`covering-alert-${alertId}`);
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect(emailSection.getByTestId("covering-alerts-status")).toHaveText("Saved.");
  expect((await listAlerts(page.request)).find((a) => a.id === alertId)?.covers.ids.report).not.toContain(jobId);
  await page.goto("/alerts");
  await expect(row).toContainText("Nothing yet");

  await page.goto(`/jobs?edit=job:${jobId}`);
  await expect(box).not.toBeChecked();
  await box.check();
  await expect(emailSection.getByTestId("covering-alerts-status")).toHaveText("Saved.");
  await page.goto(`/alerts?edit=${encodeURIComponent(alertId!)}`);
  await expect(row).toContainText("1 report");
  await expect(panel.getByTestId("alert-cover-summary")).toHaveText("Covers 1 report");

  // Delete from the Danger zone (with a confirm).
  await panel.getByTestId("alert-delete").click();
  await panel.getByTestId("alert-delete-confirm").click();
  await expect(panel).toHaveCount(0);
  await expect(row).toHaveCount(0);

  // Fresh installs have "Everything", which covers every job: narrow those for the check, then restore.
  const others = (await listAlerts(page.request)).filter((a) => coversJob(a.covers, jobId));
  try {
    for (const a of others) {
      const covers: Covers = {
        all: false,
        kinds: a.covers.kinds.filter((k) => k !== "report"),
        ids: { ...a.covers.ids, report: a.covers.ids.report.filter((id) => id !== jobId) },
      };
      expect((await page.request.put(`/api/alerts/${a.id}`, { data: { covers } })).ok()).toBeTruthy();
    }
    await page.goto(`/jobs?edit=job:${jobId}`);
    await expect(page.getByTestId("report-panel").getByTestId("covering-alerts")).toContainText("No alert covers this job");
  } finally {
    for (const a of others) await page.request.put(`/api/alerts/${a.id}`, { data: { covers: a.covers } });
  }
});

test("alerts: tick an alert while creating a job, and the new job joins it on save", async ({ page }) => {
  const suffix = Math.random().toString(36).slice(2, 8);
  const jobName = `E2E New Job ${suffix}`;
  const empty: Covers = { all: false, kinds: [], ids: { report: [], automation: [], investigation: [] } };
  const res = await page.request.post("/api/alerts", {
    data: { name: `E2E Pick Alert ${suffix}`, when: "found", covers: empty, userIds: [], emails: [`e2e-pick-${suffix}@contoso.com`] },
  });
  expect(res.ok()).toBeTruthy();
  const alertId = (await res.json()).data.id as string;

  try {
    await page.goto("/jobs?new=report:sign-in-anomalies");
    const panel = page.getByTestId("report-panel");
    await expect(panel).toBeVisible();
    await panel.getByTestId("job-name").fill(jobName);
    const box = panel.getByTestId(`covering-alert-${alertId}`);
    await expect(box).toBeEnabled();
    await expect(box).not.toBeChecked();
    await box.check();
    await panel.getByTestId("submit-job").click();
    await expect(page).toHaveURL(/\/jobs$/);

    const jobs = (await (await page.request.get("/api/jobs")).json()).data as Array<{ id: string; name: string }>;
    const jobId = jobs.find((j) => j.name === jobName)?.id;
    expect(jobId).toBeTruthy();
    const alert = (await listAlerts(page.request)).find((a) => a.id === alertId);
    expect(alert?.covers.ids.report).toEqual([jobId]);
    await page.request.delete(`/api/jobs/${jobId}`);
  } finally {
    await page.request.delete(`/api/alerts/${alertId}`);
  }
});

test("alerts: a failed load offers Retry, which loads the list", async ({ page }) => {
  let fail = true;
  await page.route("**/api/alerts", (route) => fail
    ? route.fulfill({ status: 500, json: { success: false, error: { code: "INTERNAL_ERROR", message: "Internal error" } } })
    : route.fulfill({ json: { success: true, data: [
        { id: "retry-alert", name: "Retry check", covers: { all: true, kinds: [], ids: { report: [], automation: [], investigation: [] } }, userIds: [], emails: ["ops@contoso.example"], pendingEmails: [], when: "every_run" },
      ] } }));
  await page.goto("/alerts");
  const error = page.getByTestId("alerts-load-error");
  await expect(error).toContainText("Internal error");
  await expect(page.getByText("No alerts yet")).toHaveCount(0);

  fail = false;
  await error.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByTestId("alert-row-Retry check")).toBeVisible();
  await expect(error).toHaveCount(0);
});
