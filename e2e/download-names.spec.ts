import { expect, test } from "@playwright/test";

test("A downloaded run is named after its job and the day it ran", async ({ page }) => {
  const created = await page.request.post("/api/jobs", {
    data: { name: "משתמשים בסיכון: EU/US", reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily", status: "disabled" },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const job = (await created.json()).data;
  try {
    // Microsoft 365 isn't connected here, so the run fails. It still has a page and a CSV summary.
    const run = (await (await page.request.post(`/api/jobs/${job.id}/run`)).json()).data;
    const { timezone } = (await (await page.request.get("/api/settings")).json()).data;
    const day = new Date(run.startedAt).toLocaleDateString("en-CA", { timeZone: timezone });

    await page.goto(`/runs/${run.id}`);
    const downloading = page.waitForEvent("download");
    await page.getByTestId("download-csv").click();
    expect((await downloading).suggestedFilename()).toBe(`argus-משתמשים-בסיכון-EU-US-${day}.csv`);
  } finally {
    await page.request.delete(`/api/jobs/${job.id}`);
  }
});
