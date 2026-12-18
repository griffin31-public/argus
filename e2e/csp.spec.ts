import { test, expect, type Page } from "@playwright/test";

/** Every page is served with a nonce-based Content Security Policy and still works under it. */

const PAGES = [
  "/dashboard",
  "/jobs",
  "/catalog",
  "/alerts",
  "/activity",
  "/agents",
  "/settings",
  "/settings/users",
  "/settings/integrations",
  "/settings/ai",
  "/settings/backups",
  "/settings/api",
  "/settings/account",
];

function watchViolations(page: Page): string[] {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) violations.push(m.text());
  });
  return violations;
}

test("pages carry a per-request script nonce and load without policy violations", async ({ page }) => {
  const violations = watchViolations(page);
  const nonces = new Set<string>();
  for (const path of PAGES) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBeLessThan(400);
    const csp = res?.headers()["content-security-policy"] ?? "";
    expect(csp, path).toContain("'strict-dynamic'");
    expect(csp, path).toContain("object-src 'none'");
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
    expect(nonce, path).toBeTruthy();
    nonces.add(nonce!);
    // The page hydrated: client components respond.
    await expect(page.locator("main, [data-testid]").first()).toBeVisible();
  }
  expect(nonces.size).toBe(PAGES.length);
  expect(violations).toEqual([]);
});

test("injected HTML can't run script (inline event handler)", async ({ page }) => {
  await page.goto("/dashboard");
  const violations = watchViolations(page);
  // What an HTML injection looks like: markup with an inline handler, not a script tag.
  await page.evaluate(() => {
    const div = document.createElement("div");
    div.innerHTML = `<img src="/no-such-image.png" onerror="window.__injected = true">`;
    document.body.appendChild(div);
  });
  await expect.poll(() => violations.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as unknown as { __injected?: boolean }).__injected === true)).toBe(false);
});

test("the sign-in page works under the policy", async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ baseURL, extraHTTPHeaders: {} });
  const page = await ctx.newPage();
  const violations = watchViolations(page);
  const res = await page.goto("/login");
  expect(res?.headers()["content-security-policy"]).toContain("'nonce-");
  await page.getByLabel("Username").fill("nobody");
  await page.getByLabel("Password", { exact: true }).fill("wrong password");
  await page.getByRole("button", { name: "Sign in" }).click();
  // The form is handled by client script, which must have run.
  await expect(page.getByRole("alert").or(page.getByText(/incorrect|invalid|wrong/i)).first()).toBeVisible();
  expect(violations).toEqual([]);
  await ctx.close();
});
