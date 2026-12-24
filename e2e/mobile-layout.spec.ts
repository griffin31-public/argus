import { test, expect } from "@playwright/test";

/** On a phone (390 px) no page scrolls sideways; wide tables scroll inside their card. */

const PAGES = [
  "/dashboard",
  "/jobs",
  "/catalog",
  "/catalog?type=automation",
  "/alerts",
  "/activity",
  "/agents",
  "/settings",
  "/settings/users",
  "/settings/integrations",
  "/settings/ai",
  "/settings/backups",
  "/settings/api",
];

test.use({ viewport: { width: 390, height: 844 } });

test("no page is wider than a phone screen", async ({ page }) => {
  // A job with a long name and tags, so Jobs and Dashboard have a real row.
  const res = await page.request.post("/api/jobs", {
    data: {
      name: "Mobile layout check with a fairly long job name",
      reportType: "sign-in-anomalies",
      scheduleType: "preset",
      schedulePreset: "daily",
      tags: ["mobile", "layout"],
    },
  });
  expect(res.ok()).toBeTruthy();
  const jobId = (await res.json()).data.id as string;
  try {
    const wide: string[] = [];
    for (const path of PAGES) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const { scroll, view } = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        view: document.documentElement.clientWidth,
      }));
      if (scroll > view) wide.push(`${path}: ${scroll}px`);
    }
    expect(wide).toEqual([]);
  } finally {
    await page.request.delete(`/api/jobs/${jobId}`);
  }
});

test("a Jobs row opens its panel on a phone, where its actions are", async ({ page }) => {
  const res = await page.request.post("/api/jobs", {
    data: { name: "Mobile panel check", reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily" },
  });
  const jobId = (await res.json()).data.id as string;
  try {
    await page.goto("/jobs");
    await page.getByTestId("job-search").fill("Mobile panel check");
    await page.getByTestId("data-row").first().click();
    await expect(page).toHaveURL(/edit=job/);
  } finally {
    await page.request.delete(`/api/jobs/${jobId}`);
  }
});

test("the setup button stays behind the open menu", async ({ page }) => {
  await page.route("**/api/onboarding/state", (route) => route.fulfill({
    json: { success: true, data: { integrationStatus: "disconnected", deployed: false, hasMailSend: false, hasAlert: false, jobsCount: 0 } },
  }));
  await page.goto("/dashboard");
  await expect(page.getByTestId("setup-pill")).toBeVisible();
  await page.getByTestId("nav-toggle").click();
  const credit = page.getByRole("dialog").getByTestId("griffin31-credit");
  await expect(credit).toBeVisible();
  // Playwright refuses a click on a covered element. `trial` checks that without opening the site.
  await credit.click({ trial: true, timeout: 5_000 });
  // Closing the menu brings the button back within reach.
  await page.keyboard.press("Escape");
  await page.getByTestId("setup-pill").click({ trial: true });
});
