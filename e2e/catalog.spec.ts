import { test, expect } from "@playwright/test";

/**
 * Catalog discovery tile grid + E1.3 discoverability (search/filters/drawer).
 * Operator: airy 2-col tiles, icon-on-wash, Add report deep-link (Q1),
 * card body opens detail drawer (does not navigate).
 */

test.describe("Catalog — discovery tile grid", () => {
  test("AC-OP3: tiles use soft radius (Operator DNA — non-zero, themed)", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/catalog");
    const tile = page.locator('[data-testid^="catalog-card-"]').first();
    await expect(tile).toBeVisible();
    const radius = await tile.evaluate(
      (el) => parseFloat(getComputedStyle(el).borderTopLeftRadius),
    );
    expect(radius).toBeGreaterThan(0);
  });

  test("AC-UI9: each tile shows exactly one always-visible CTA, no <img>/emoji", async ({ page }) => {
    await page.goto("/catalog");
    const tiles = page.locator('[data-testid^="catalog-card-"]');
    const count = await tiles.count();
    expect(count).toBeGreaterThan(0);

    // No raster images anywhere in the grid (icons are inline SVG).
    expect(await page.locator('[data-testid^="catalog-card-"] img').count()).toBe(0);

    const first = tiles.first();
    // "Add another" once that report already runs as a job (an earlier spec may add one).
    await expect(first.getByText(/^Add (report|another)$/)).toBeVisible();
    await expect(first.locator("svg")).toHaveCount(1); // the category icon tile
  });

  test("Q1: Add report deep-link funnels to creation page with report preselected", async ({ page }) => {
    await page.goto("/catalog");
    await page.getByTestId("catalog-create-risky-users").click();
    await expect(page).toHaveURL(/\?new=report:risky-users/);
    await expect(page.getByTestId("report-panel")).toBeVisible();
  });

  test("E1.3: card body opens detail drawer (does not navigate)", async ({ page }) => {
    await page.goto("/catalog");
    await page.getByTestId("catalog-card-risky-users").click();
    await expect(page).toHaveURL(/\/catalog/);
    const drawer = page.getByTestId("catalog-drawer");
    await expect(drawer).toBeVisible();
    await expect(page.getByTestId("catalog-drawer-name")).toContainText(/Risky Users/i);
    await expect(page.getByTestId("catalog-drawer-create")).toBeVisible();
  });

  test("E1.3: Esc / close dismisses drawer", async ({ page }) => {
    await page.goto("/catalog");
    await page.getByTestId("catalog-card-risky-users").click();
    await expect(page.getByTestId("catalog-drawer")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("catalog-drawer")).toHaveCount(0);

    await page.getByTestId("catalog-card-risky-users").click();
    await page.getByTestId("catalog-drawer-panel-close").click();
    await expect(page.getByTestId("catalog-drawer")).toHaveCount(0);
  });

  test("E1.3: search filters cards; clear restores", async ({ page }) => {
    await page.goto("/catalog");
    const before = await page.locator('[data-testid^="catalog-card-"]').count();
    expect(before).toBeGreaterThan(1);

    await page.getByTestId("catalog-search").fill("risky-users");
    await expect(page.getByTestId("catalog-card-risky-users")).toBeVisible();
    // Narrow query should leave only matching cards.
    const after = await page.locator('[data-testid^="catalog-card-"]').count();
    expect(after).toBeLessThan(before);
    expect(after).toBeGreaterThan(0);

    await page.getByTestId("catalog-search").fill("zzz-no-such-report-xyz");
    await expect(page.getByText("Nothing in the catalog matches")).toBeVisible();
    await page.getByTestId("clear-filters").click();
    await expect(page.locator('[data-testid^="catalog-card-"]')).toHaveCount(before);
  });

  test("type filter: Reports / Automations narrow the grid, All restores", async ({ page }) => {
    await page.goto("/catalog");
    const cards = page.locator('[data-testid^="catalog-card-"]');
    const all = await cards.count();

    await page.getByTestId("catalog-type-automation").click();
    await expect(page).toHaveURL(/\/catalog\?type=automation/);
    await expect(page.locator('[data-testid^="catalog-card-"][data-item-type="report"]')).toHaveCount(0);
    const autos = await page.locator('[data-testid^="catalog-card-"][data-item-type="automation"]').count();
    expect(autos).toBeGreaterThan(0);

    await page.getByTestId("catalog-type-report").click();
    await expect(page.locator('[data-testid^="catalog-card-"][data-item-type="automation"]')).toHaveCount(0);
    const reports = await cards.count();
    expect(reports + autos).toBe(all);

    await page.getByTestId("catalog-type-all").click();
    await expect(cards).toHaveCount(all);
  });

  test("automation card: Set up opens the audit-mode policy dialog", async ({ page }) => {
    await page.goto("/catalog?type=automation");
    const card = page.getByTestId("catalog-card-high-risk-user-containment");
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute("data-item-type", "automation");
    await expect(card.getByText("Automation", { exact: true })).toBeVisible();

    await page.getByTestId("catalog-setup-high-risk-user-containment").click();
    const dialog = page.getByTestId("new-policy-panel");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/Starts in Audit mode/)).toBeVisible();
  });

  test("the panel shows what's needed to decide, and links to the website for the rest", async ({ page }) => {
    await page.goto("/catalog?type=automation");
    await page.getByTestId("catalog-card-high-risk-user-containment").click();
    const drawer = page.getByTestId("catalog-drawer");
    await expect(drawer).toHaveAttribute("data-item-type", "automation");
    await expect(page.getByTestId("catalog-drawer-description")).toHaveText(
      "Blocks sign-in and ends the sessions of users flagged at risk by Entra ID Protection.",
    );
    await expect(page.getByTestId("catalog-drawer-perms")).toContainText("6 permissions, asked for when you connect the app");
    await expect(page.getByTestId("catalog-drawer-setup")).toHaveText("Set up automation");
    await expect(page.getByTestId("catalog-risk-high-risk-user-containment")).toContainText("Big changes");
    await expect(page.getByTestId("catalog-drawer-in-use")).toContainText("Not yet");
    await expect(page.getByTestId("catalog-drawer-docs")).toHaveAttribute(
      "href",
      "https://argus.griffin31.com/catalog/automations/high-risk-user-containment",
    );

    await page.goto("/catalog?type=report");
    await page.getByTestId("catalog-card-risky-users").click();
    await expect(page.getByTestId("catalog-drawer-docs")).toHaveAttribute("href", "https://argus.griffin31.com/catalog/reports/risky-users");
  });

  test("a permission is one line when granted, and named when it's missing", async ({ page }) => {
    const answer = (data: unknown) => ({ json: { success: true, data } });
    await page.route("**/api/settings/permissions", (r) => r.fulfill(answer({ status: "ok", missing: [] })));
    await page.goto("/catalog");
    await page.getByTestId("catalog-card-provisioning-summary").click();
    const perms = page.getByTestId("catalog-drawer-perms");
    await expect(perms).toContainText("2 permissions, all granted");
    await expect(perms).not.toContainText("AuditLog.Read.All");

    await page.route("**/api/settings/permissions", (r) => r.fulfill(answer({ status: "missing", missing: ["AuditLog.Read.All"] })));
    await page.goto("/catalog");
    await page.getByTestId("catalog-card-provisioning-summary").click();
    await expect(perms).toContainText("1 of 2 is missing");
    await expect(perms).toContainText("AuditLog.Read.All");
    await expect(perms).not.toContainText("Directory.Read.All");
    await expect(perms.getByRole("link", { name: /Grant in Integrations/ })).toBeVisible();
  });

  test("/automations/catalog redirects to the unified catalog filtered to automations", async ({ page }) => {
    await page.goto("/automations/catalog");
    await expect(page).toHaveURL(/\/catalog\?type=automation/);
    await expect(page.getByTestId("catalog-type-automation")).toHaveAttribute("aria-selected", "true");
  });

  test("packs strip shows report and automation packs", async ({ page }) => {
    await page.goto("/catalog");
    await page.getByTestId("catalog-packs").click();
    await expect(page.getByTestId("catalog-pack-secops")).toHaveAttribute("data-pack-type", "report");
    await expect(page.getByTestId("catalog-pack-zero-trust-guardrails")).toHaveAttribute("data-pack-type", "automation");
  });

  test("E1.3: category filter narrows the grid", async ({ page }) => {
    await page.goto("/catalog");
    await page.getByTestId("catalog-category").selectOption("security");
    const cards = page.locator('[data-testid^="catalog-card-"]');
    await expect(cards.first()).toBeVisible();
    expect(await cards.count()).toBe(await page.locator('[data-testid^="catalog-card-"][data-category="security"]').count());
  });
});

test("an automation offers the one-time automation-app setup right in the catalog", async ({ page }) => {
  await page.goto("/catalog?type=automation");
  await page.getByTestId("catalog-card-inactive-user-disable").click();
  const setup = page.getByTestId("catalog-drawer-automation-app");
  await expect(setup).toContainText("One-time setup");
  await expect(setup.getByTestId("setup-deploy")).toHaveText("Connect the automation app");
});

test("adding a report from the catalog says so, then shows it is already in Jobs", async ({ page }) => {
  // Quick enable: a toast with a link to the new job, then no second one-click add.
  await page.goto("/catalog");
  await page.getByTestId("catalog-card-mailbox-quota").click();
  await expect(page.getByTestId("catalog-drawer-already-in-jobs")).toHaveCount(0);
  await page.getByTestId("catalog-drawer-quick-enable").click();
  const toast = page.getByTestId("toast").filter({ hasText: "to Jobs" });
  await expect(toast).toBeVisible();
  await expect(toast.getByTestId("toast-action")).toHaveText("Open in Jobs");
  // The drawer is a modal dialog: the toast must sit above it and take clicks.
  await toast.getByTestId("toast-action").click({ trial: true });
  await expect(page.getByTestId("catalog-drawer-already-in-jobs")).toBeVisible();
  // The notice is the only place that says it's in use.
  await expect(page.getByTestId("catalog-drawer-in-use")).toHaveCount(0);
  await expect(page.getByTestId("catalog-drawer-quick-enable")).toHaveCount(0);
  await expect(page.getByTestId("catalog-drawer-create")).toHaveText("Add another");

  // The add form warns too, and its button says "Add another".
  await page.getByTestId("catalog-drawer-create").click();
  await expect(page.getByTestId("report-already-in-jobs")).toBeVisible();
  await expect(page.getByTestId("submit-job")).toHaveText("Add another");
  await page.getByTestId("submit-job").click();
  await expect(page.getByTestId("report-panel")).toHaveCount(0);
  await expect(page.getByTestId("toast").filter({ hasText: "to Jobs" }).last()).toBeVisible();

  // The card itself now reads "Add another".
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("catalog-create-mailbox-quota")).toHaveText(/Add another/);

  // "Open in Jobs" opens the new job's panel on Jobs.
  await page.getByTestId("catalog-card-mailbox-quota").click();
  await page.getByTestId("catalog-drawer-create").click();
  await page.getByTestId("submit-job").click();
  await page.getByTestId("toast").filter({ hasText: "to Jobs" }).last().getByTestId("toast-action").click();
  await expect(page).toHaveURL(/\/jobs\?edit=job(:|%3A)/);
  await expect(page.getByTestId("report-panel")).toBeVisible();
});
