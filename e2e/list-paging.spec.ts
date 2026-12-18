import { test, expect, type APIRequestContext } from "@playwright/test";

/** Jobs and Users show 50 rows at first; "Load more" adds the next 50. */

async function makeJobs(request: APIRequestContext, n: number, tag: string): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const res = await request.post("/api/jobs", {
      data: { name: `Paging ${tag} ${String(i).padStart(2, "0")}`, reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily", tags: [tag] },
    });
    expect(res.ok()).toBeTruthy();
    ids.push((await res.json()).data.id);
  }
  return ids;
}

test("Jobs shows 50 rows, then the rest after Load more; a filter starts again at one page", async ({ page }) => {
  const tag = `pg${Math.random().toString(36).slice(2, 7)}`;
  const ids = await makeJobs(page.request, 60, tag);
  try {
    await page.goto("/jobs");
    await page.getByTestId(`tag-${tag}`).click();
    await expect(page.getByTestId("job-count")).toHaveText("60 jobs");
    await expect(page.getByTestId("data-row")).toHaveCount(50);
    await expect(page.getByTestId("jobs-more")).toContainText("Showing 50 of 60");
    await page.getByTestId("jobs-more-button").click();
    await expect(page.getByTestId("data-row")).toHaveCount(60);
    await expect(page.getByTestId("jobs-more")).toHaveCount(0);

    // A new search shows its own first page, and no footer when everything fits.
    await page.getByTestId("job-search").fill(`Paging ${tag} 0`);
    await expect(page.getByTestId("data-row")).toHaveCount(10);
    await expect(page.getByTestId("jobs-more")).toHaveCount(0);
    await page.getByTestId("job-search").fill("");
    await expect(page.getByTestId("data-row")).toHaveCount(50);
  } finally {
    for (const id of ids) await page.request.delete(`/api/jobs/${id}`);
  }
});

test("Users shows 50 rows, then the rest after Load more", async ({ page }) => {
  const prefix = `pg${Math.random().toString(36).slice(2, 7)}`;
  const ids: string[] = [];
  for (let i = 0; i < 55; i++) {
    const res = await page.request.post("/api/users", { data: { username: `${prefix}-${String(i).padStart(2, "0")}`, role: "viewer" } });
    expect(res.ok()).toBeTruthy();
    ids.push((await res.json()).data.user.id);
  }
  try {
    // The API pages too when asked.
    const first = await (await page.request.get("/api/users?limit=20")).json();
    expect(first.data).toHaveLength(20);
    expect(first.meta.nextCursor).toBeTruthy();

    await page.goto("/settings/users");
    await page.getByLabel("Search users").fill(prefix);
    await expect(page.getByTestId("users-table").locator("tbody tr")).toHaveCount(50);
    await expect(page.getByTestId("users-more")).toContainText("Showing 50 of 55");
    await page.getByTestId("users-more-button").click();
    await expect(page.getByTestId("users-table").locator("tbody tr")).toHaveCount(55);
  } finally {
    for (const id of ids) await page.request.delete(`/api/users/${id}`);
  }
});
